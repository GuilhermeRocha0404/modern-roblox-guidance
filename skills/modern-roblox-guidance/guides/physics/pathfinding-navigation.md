---
name: pathfinding-navigation
description: Build reliable NPC navigation with PathfindingService CreatePath, ComputeAsync, Path.Blocked, PathfindingModifier, and PathfindingLink without per-frame recompute spikes.
category: physics
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - PathfindingService
  - PathfindingService.CreatePath
  - Path
  - Path.ComputeAsync
  - Path.GetWaypoints
  - Path.Blocked
  - PathfindingModifier
  - PathfindingLink
tags:
  - pathfinding
  - npc
  - enemy
  - ai
  - navmesh
  - navigation
  - pathfindingmodifier
  - pathfindinglink
  - waypoints
---

# Modern NPC Pathfinding & Navigation

## Baseline & Support

- **Status:** `live` across Roblox servers.
- **Limits:** the straight-line distance from start to finish must not exceed 3,000 studs, and a computation can fail earlier by exceeding 20,000 nodes.
- **Why It Matters:** `FindPathAsync` / `ComputeRawPathAsync` / `ComputeSmoothPathAsync` are deprecated, and naive AI-generated loops calling `ComputeAsync` every frame destroy server frame budgets.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Computing routes | `PathfindingService:CreatePath(agentParams)` + `pcall(path.ComputeAsync, path, start, goal)` | `FindPathAsync`, `ComputeRawPathAsync`, `ComputeSmoothPathAsync` |
| Area avoidance / hazard cost | `PathfindingModifier` (`Label`, `PassThrough`) + `Costs` table in `CreatePath` | Invisible wall hacks or hardcoding obstacle coordinates |
| Gaps, doors, teleports, ladders | `PathfindingLink` (`Attachment0`, `Attachment1`, `Label`) + `Enum.PathWaypointAction.Custom` | Hoping random `Humanoid.Jump = true` clears every gap |
| Dynamic obstacles | Connect `path.Blocked` and throttle recomputation (e.g., 0.25–0.5s cooldown) | Recomputing `ComputeAsync` inside `Heartbeat` every frame |

- **MANDATORY:** Always wrap `path:ComputeAsync(start, goal)` in `pcall` and verify `path.Status == Enum.PathStatus.Success` before reading `path:GetWaypoints()`.
- **MANDATORY:** Lock NPC `HumanoidRootPart:SetNetworkOwner(nil)` on the server so player proximity never steals NPC physics ownership and stalls movement.
- **DO:** Tune `AgentRadius`, `AgentHeight`, `AgentCanJump`, `AgentCanClimb`, `WaypointSpacing`, and `Costs` accurately to the NPC rig dimensions so large bosses do not wedge into narrow doorways.
- **DO:** Handle `Enum.PathWaypointAction.Jump` and `Enum.PathWaypointAction.Custom` (from `PathfindingLink`) explicitly when iterating waypoints, and disconnect `path.Blocked` / `MoveToFinished` on cancel or NPC death.
- **DO NOT:** Yield on `humanoid.MoveToFinished:Wait()` without a timeout or cancellation guard — `Humanoid:MoveTo` times out after 8 seconds by default and leaves stuck NPCs frozen if interrupted.

## Core Implementation

```luau
--!strict
-- Throttled, cancellable NPC path follower using CreatePath + ComputeAsync + Blocked recovery.
local PathfindingService = game:GetService("PathfindingService")

export type AgentConfig = {
	AgentRadius: number,
	AgentHeight: number,
	AgentCanJump: boolean,
	AgentCanClimb: boolean,
	Costs: { [string]: number }?,
}
local function computeSafeWaypoints(startPos: Vector3, goalPos: Vector3, config: AgentConfig): (Path?, { PathWaypoint }?)
	local path = PathfindingService:CreatePath({
		AgentRadius = config.AgentRadius,
		AgentHeight = config.AgentHeight,
		AgentCanJump = config.AgentCanJump,
		AgentCanClimb = config.AgentCanClimb,
		Costs = config.Costs,
	})

	local ok, err = pcall(function()
		path:ComputeAsync(startPos, goalPos)
	end)
	if not ok then
		warn(`Path ComputeAsync error: {tostring(err)}`)
		return nil, nil
	end
	if path.Status ~= Enum.PathStatus.Success then
		return nil, nil
	end
	return path, path:GetWaypoints()
end

local function followPath(
	humanoid: Humanoid,
	rootPart: BasePart,
	goalPos: Vector3,
	config: AgentConfig,
	onFinished: (reached: boolean) -> (),
	-- Traverses a PathfindingLink (may yield); return false to abort.
	onCustomAction: ((waypoint: PathWaypoint) -> boolean)?
): () -> ()
	local path, waypoints = computeSafeWaypoints(rootPart.Position, goalPos, config)
	if path == nil or waypoints == nil or #waypoints < 2 then
		if path ~= nil then
			path:Destroy()
		end
		onFinished(false)
		return function() end
	end

	local finished = false
	local traversing = false
	local currentIndex = 2
	local connections: { RBXScriptConnection } = {} -- all released in finish()
	local timeoutThread: thread? = nil

	local function cancelTimeout(): ()
		if timeoutThread ~= nil and coroutine.status(timeoutThread) == "suspended" then
			pcall(task.cancel, timeoutThread)
		end
	end

	local function finish(reached: boolean): ()
		if finished then
			return
		end
		finished = true
		cancelTimeout() -- also drops the pending segment timer
		for _, connection in connections do
			connection:Disconnect()
		end
		path:Destroy()
		onFinished(reached)
	end

	local function stepToCurrentWaypoint(): ()
		if finished or humanoid.Health <= 0 or humanoid.Parent == nil then
			finish(false)
			return
		end
		cancelTimeout()
		local wp = waypoints[currentIndex]
		if wp.Action == Enum.PathWaypointAction.Jump then
			humanoid.Jump = true
		end
		-- Cancel stuck segments earlier than Humanoid:MoveTo's 8-second default timeout.
		timeoutThread = task.delay(6, function()
			finish(false)
		end)
		humanoid:MoveTo(wp.Position)
	end

	-- Event-driven traversal: Blocked, Died, Destroying, or cancel() abort immediately without waiting on :Wait().
	table.insert(connections, path.Blocked:Connect(function(blockedIndex: number)
		if blockedIndex >= currentIndex then
			finish(false)
		end
	end))
	table.insert(connections, humanoid.Died:Connect(function()
		finish(false)
	end))
	table.insert(connections, humanoid.Destroying:Once(function()
		finish(false)
	end))
	table.insert(connections, humanoid.MoveToFinished:Connect(function(reached: boolean)
		-- Ignore MoveToFinished raised by movement inside onCustomAction.
		if finished or traversing then
			return
		end
		if not reached then
			finish(false)
			return
		end
		local reachedWaypoint = waypoints[currentIndex]
		if reachedWaypoint.Action == Enum.PathWaypointAction.Custom then
			cancelTimeout()
			if onCustomAction == nil then
				finish(false)
				return
			end
			traversing = true
			local ok, traversed = pcall(onCustomAction, reachedWaypoint)
			traversing = false
			if not ok or not traversed then
				finish(false)
				return
			end
			-- The path may have been cancelled or blocked while the custom action yielded.
			if finished then
				return
			end
		end
		currentIndex += 1
		if currentIndex > #waypoints then
			finish(true)
			return
		end
		stepToCurrentWaypoint()
	end))

	stepToCurrentWaypoint()
	return function()
		finish(false)
	end
end

return {
	computeSafeWaypoints = computeSafeWaypoints,
	followPath = followPath,
}
```

## Common AI Anti-Patterns

- **Recomputing paths inside `RunService.Heartbeat`:** `ComputeAsync` runs native navmesh queries; throttle chasing updates to ~0.25–0.5s or when target displacement exceeds 4–6 studs.
- **Starting at `waypoints[1]`:** Index 1 is the NPC's current starting position; walking to index 1 causes stutter/backtracking — start at `waypoints[2]`.
- **Leaking `Path` instances and `path.Blocked` connections:** Always disconnect `Blocked` and call `path:Destroy()` when replacing or finishing a path.

## Audit Checklist

- [ ] Uses `PathfindingService:CreatePath` + `pcall` around `ComputeAsync` + `path.Status == Enum.PathStatus.Success`.
- [ ] Path recalculation is throttled (never called every frame).
- [ ] NPC `HumanoidRootPart` locks server ownership via `SetNetworkOwner(nil)`.
- [ ] `path.Blocked` is disconnected and `path:Destroy()` is called on finish or interruption.
