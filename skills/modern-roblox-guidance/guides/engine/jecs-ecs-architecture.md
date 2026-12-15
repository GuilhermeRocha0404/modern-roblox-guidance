---
name: jecs-ecs-architecture
description: Build high-throughput data-oriented systems using Jecs (World, entities, typed components, filtered queries, and pair relationships) only when entity scale justifies ECS.
category: engine
kind: ecosystem
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - RunService.PostSimulation
tags:
  - ecs
  - jecs
  - entity
  - component
  - query
  - pair
  - relationships
  - architecture
  - data-oriented
---

# Jecs ECS Architecture (Ecosystem Recipe)

## Baseline & Support

- **Status:** `live` community ecosystem package (`Ukendio/jecs`, installable via Wally or Pesde).
- **When to Use vs. Skip:**
  - **DO use Jecs** for simulation-heavy games with hundreds to thousands of homogeneous entities (projectiles, RTS units, swarms, status-effect combat, modular buffs/debuffs, complex entity relationships).
  - **DO NOT force Jecs** onto simple games, UI state, or small prototypes where plain Luau modules + `CollectionService` + Attributes are simpler and faster to ship.

## Modern Pattern vs. Legacy

| Need | Modern Jecs Pattern (`DO`) | Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Typed component IDs | `local Position: jecs.Id<Vector3> = world:component()` | Untyped string keys or storing OOP class instances inside components |
| Filtered iteration | `world:query(Position, Velocity):with(Active):without(Frozen)` | Fetching all entities and running nested `world:has()` checks inside the loop |
| Ownership / hierarchy / targets | Built-in `jecs.pair(jecs.ChildOf, parent)` (cascades deletion automatically) & `jecs.Wildcard` | Manual adjacency arrays that go stale when entities despawn |
| Structural mutations during query | Collect entities to despawn/add/remove, apply after loop (or defer) | Mutating an entity's archetype blindly inside hot queries without care |

- **MANDATORY:** Keep components as plain data (numbers, `Vector3`, `CFrame`, small structs, tags) — put behavior in stateless system functions that run in deterministic phase order (`PreSimulation`, `PostSimulation`, `Heartbeat`).
- **DO:** Use built-in `jecs.ChildOf` for parent-child ownership (it carries `OnDeleteTarget = Delete` and `Exclusive`, so `world:delete(parent)` cascades to children automatically), and custom `jecs.pair(Relation, Target)` for graphs like `TargetedBy`, `EquippedIn`, or status stacks instead of nesting arrays inside component structs.
- **DO:** Cache query objects (`:cached()`) when iterating the exact same component signature every frame on large worlds.
- **DO NOT:** Mix OOP methods onto Jecs component values; components hold state, systems hold logic.

## Core Implementation

```luau
--!strict

-- Requires Ukendio/jecs installed via Wally/Pesde (typed here via jecs module).
local jecs = require(game:GetService("ReplicatedStorage").Packages.jecs)

local world = jecs.world()

local Position = world:component() :: jecs.Id<Vector3>
local Velocity = world:component() :: jecs.Id<Vector3>
local Active: jecs.Id<nil> = world:entity()
local Frozen: jecs.Id<nil> = world:entity()

local function spawnProjectile(origin: Vector3, velocity: Vector3, owner: jecs.Entity): jecs.Entity
	local entity = world:entity()
	world:set(entity, Position, origin)
	world:set(entity, Velocity, velocity)
	world:add(entity, Active)
	-- Built-in jecs.ChildOf cascades deletion automatically when `owner` is deleted.
	world:add(entity, jecs.pair(jecs.ChildOf, owner))
	return entity
end

local function stepMovement(deltaTime: number): ()
	for entity, pos, vel in world:query(Position, Velocity):with(Active):without(Frozen) do
		world:set(entity, Position, pos + vel * deltaTime)
	end
end

local function despawnFrozen(): ()
	-- Defer structural deletions outside the query loop for non-cascading filters.
	local toDelete: { jecs.Entity } = {}
	for entity in world:query(Active, Frozen) do
		table.insert(toDelete, entity)
	end
	for _, entity in toDelete do
		world:delete(entity)
	end
end

return {
	world = world,
	Position = Position,
	Velocity = Velocity,
	spawnProjectile = spawnProjectile,
	stepMovement = stepMovement,
	despawnFrozen = despawnFrozen,
}
```

## Common AI Anti-Patterns

- **Putting ECS inside simple UI menus or singletons:** Adds indirection with zero performance benefit.
- **Hallucinating Matter/Flecs APIs on Jecs:** Jecs uses `world:entity()`, `world:component()`, `world:set(e, id, val)`, `world:add(e, tag)`, `world:query(...)` — not `world:spawn(Component({ ... }))` from legacy Matter.
- **Adding/removing components on every tick for boolean toggles:** Archetype transitions move data between tables; for rapidly toggling flags, consider a boolean field inside a component instead of thrashing tags every frame.

## Audit Checklist

- [ ] ECS is justified by entity count or compositional complexity (not forced on trivial state).
- [ ] Components store plain data/tags only; systems execute in an explicit deterministic order.
- [ ] Queries use `:with()` / `:without()` and `jecs.pair()` for relationships.
- [ ] Entity deletion inside query loops is deferred to a list applied after iteration.
