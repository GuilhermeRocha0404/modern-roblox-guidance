---
name: jecs-ecs-architecture
description: Build high-throughput data-oriented systems using Jecs (World, entities, typed components, filtered queries, and pair relationships) only when entity scale justifies ECS.
category: engine
kind: ecosystem
maturity: live
last-verified: 2026-12-30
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

- **Status:** `live` community ecosystem package ([`Ukendio/jecs`](https://github.com/Ukendio/jecs)). Written for `1.0.x`.
- **Install:** `ukendio/jecs` on Wally. Copies on the Pesde registry under other scopes are not published under the author's name.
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
- **DO:** Know that a `jecs.Wildcard` query matches at most one pair per entity, and which one is undefined. To read every target of a relation, call `world:target(entity, relation, index)` with `index` starting at `0` until it returns `nil`. Do not use `world:targets()`: `1.0.15` has it, but it is already removed on `main`.
- **DO:** Cache query objects (`:cached()`) when iterating the exact same component signature every frame on large worlds.
- **DO NOT:** Mix OOP methods onto Jecs component values; components hold state, systems hold logic.

## Core Implementation

```luau
--!strict

-- Requires the ukendio/jecs Wally package.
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
	-- Collect first, then delete after the query loop has finished.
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
- **Adding/removing ordinary components on every tick:** Each change moves the entity to another archetype and copies its component values. For flags that toggle often (status effects, one-frame markers), mark the id with `world:add(Stunned, jecs.DontFragment)` or use a boolean field inside a component. With `DontFragment`:
  - Add the trait before the id is first added to any entity.
  - Queries are slower to read it, because every row is checked.
  - A query made only of `DontFragment` terms cannot be `:cached()`.

## Audit Checklist

- [ ] ECS is justified by entity count or compositional complexity (not forced on trivial state).
- [ ] Components store plain data/tags only; systems execute in an explicit deterministic order.
- [ ] Queries use `:with()` / `:without()` and `jecs.pair()` for relationships.
- [ ] Entity deletion inside query loops is deferred to a list applied after iteration.
- [ ] Frequently toggled ids use `jecs.DontFragment` (set before first use) or a boolean field.

## Sources

- [Ukendio/jecs](https://github.com/Ukendio/jecs): `how_to/` (queries, wildcards, targets, `044_dont_fragment`), `src/jecs.luau`, `CHANGELOG.md` (checked at `1.0.15`).
