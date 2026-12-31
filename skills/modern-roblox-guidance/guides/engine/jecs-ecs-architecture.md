---
name: jecs-ecs-architecture
description: Build high-throughput data-oriented systems using Jecs (World, entities, typed components, filtered queries, and pair relationships) only when entity scale justifies ECS.
category: engine
kind: ecosystem
maturity: live
last-verified: 2026-12-31
roblox-apis:
  - RunService.PreSimulation
  - RunService.PostSimulation
  - RunService.Heartbeat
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
- **Install:** `ukendio/jecs` on Wally. The Pesde registry only has copies under other scopes, and they are behind (`0.11.0` when checked). Wally's link module only does `return require(...)`, so it does not re-export types and `jecs.Id<T>` is an unknown type to the type checker (the code still runs). *Recommendation:* after each `wally install`, run [`wally-package-types`](https://github.com/JohnnyMorganz/wally-package-types), which adds the exports.
- **When to Use vs. Skip** (*Recommendation*):
  - **DO use Jecs** for simulation-heavy games with hundreds to thousands of homogeneous entities (projectiles, RTS units, swarms, status-effect combat, modular buffs/debuffs, complex entity relationships).
  - **DO NOT force Jecs** onto simple games, UI state, or small prototypes where plain Luau modules + `CollectionService` + Attributes are simpler and faster to ship.

## Modern Pattern vs. Legacy

| Need | Modern Jecs Pattern (`DO`) | Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Typed component IDs | `local Position: jecs.Id<Vector3> = world:component()` | Untyped string keys or (*Recommendation*) storing OOP class instances inside components |
| Filtered iteration | `world:query(Position, Velocity):with(Active):without(Frozen)` | Fetching all entities and running nested `world:has()` checks inside the loop |
| Ownership / hierarchy / targets | Built-in `jecs.pair(jecs.ChildOf, parent)` (cascades deletion automatically) & `jecs.Wildcard` | Manual adjacency arrays that go stale when entities despawn |
| Structural mutations during query | Deleting the entity the loop is on is safe. *Recommendation:* for anything else (deleting other entities, adding or removing components), collect and apply after the loop, or defer | *Recommendation:* avoid deleting *other* entities, or adding components, inside the loop: some entities can be visited twice |

- *Recommendation:* Keep components as plain data (numbers, `Vector3`, `CFrame`, small structs, tags) — put behavior in stateless system functions that run in deterministic phase order (`PreSimulation`, `PostSimulation`, `Heartbeat`).
- **DO:** Stay within 256 component ids per world (`world:component()` plus preregistered `jecs.component()`); past that, creating one errors.
- **DO:** Use built-in `jecs.ChildOf` for parent-child ownership (it carries `OnDeleteTarget = Delete` and `Exclusive`, so `world:delete(parent)` cascades to children automatically), and custom `jecs.pair(Relation, Target)` for graphs like `TargetedBy`, `EquippedIn`, or status stacks instead of nesting arrays inside component structs. When a target is deleted, a custom pair is only removed from its holders by default; add `jecs.Exclusive` to a relation, before its first use, to allow one target per entity.
- **DO:** Watch fragmentation: each new pair target creates new archetypes, which every matching query must visit. For a relation with many targets, consider `jecs.DontFragment` (below). `world:cleanup()` frees empty archetypes; call it between frames or rounds, never inside a query loop or a hook.
- **MANDATORY:** Check `world:contains(entity)` before using an entity id you stored. Ids are recycled: a pair built with a deleted target can silently attach to whatever entity now uses that slot, or to the entity being created.
- **DO:** Know that a `jecs.Wildcard` query matches at most one pair per entity, and which one is undefined. To read every target of a relation, call `world:target(entity, relation, index)` with `index` starting at `0` until it returns `nil`. Do not use `world:targets()`: `1.0.15` has it, but it is already removed on `main`.
- **DO:** Cache query objects (`:cached()`) when iterating the exact same component signature every frame. Create each cached query once: every `:cached()` call registers observers in the world that stay until you call `query:fini()`. Leave ad-hoc queries uncached, and write them inline in the `for`: an uncached query object keeps its iterator, so a second loop over the same object continues where the first stopped, and yields nothing after a full pass, without an error. A cached query restarts on every loop, but its iterator state is shared: do not iterate it inside its own loop, or pairs are skipped without an error. Create a second query for the inner loop.
- **DO:** Develop with `jecs.world(true)`: debug mode raises clear errors when you `add`, `set`, `remove` or `delete` with an outdated id, or add `DontFragment` too late. It does not catch a late `Exclusive` or cleanup trait, nor a pair target whose slot was already recycled.
- **DO NOT:** Make structural changes inside an `OnRemove` hook. Schedule them with `task.defer` and check `world:contains(entity)` there.
- *Recommendation:* Do not mix OOP methods onto Jecs component values; components hold state, systems hold logic.

## Core Implementation

```luau
--!strict

-- Requires the ukendio/jecs Wally package.
local jecs = require(game:GetService("ReplicatedStorage").Packages.jecs)

local world = jecs.world()

local Position = world:component() :: jecs.Id<Vector3>
local Velocity = world:component() :: jecs.Id<Vector3>
-- Tags are plain entities. `jecs.tag()`, called before `jecs.world()`, also works and keeps ids stable.
local Active: jecs.Id<nil> = world:entity()
local Frozen: jecs.Id<nil> = world:entity()

-- Runs every frame, so it is cached and created only once.
local movingQuery = world:query(Position, Velocity):with(Active):without(Frozen):cached()

-- Returns nil if `owner` was already deleted.
local function spawnProjectile(origin: Vector3, velocity: Vector3, owner: jecs.Entity): jecs.Entity?
	if not world:contains(owner) then
		return nil
	end
	local entity = world:entity()
	world:set(entity, Position, origin)
	world:set(entity, Velocity, velocity)
	world:add(entity, Active)
	-- Built-in jecs.ChildOf cascades deletion automatically when `owner` is deleted.
	world:add(entity, jecs.pair(jecs.ChildOf, owner))
	return entity
end

local function stepMovement(deltaTime: number): ()
	for entity, pos, vel in movingQuery do
		world:set(entity, Position, pos + vel * deltaTime)
	end
end

local function despawnFrozen(): ()
	-- Collect first, then delete after the query loop has finished. Deleting only the current entity in the
	-- loop would also be safe; collecting stays safe if this later deletes other entities.
	local toDelete: { jecs.Entity } = {}
	for entity in world:query(Active, Frozen) do
		table.insert(toDelete, entity)
	end
	for _, entity in toDelete do
		if world:contains(entity) then -- May already be gone through a cascade.
			world:delete(entity)
		end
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

- **Putting ECS inside simple UI menus or lone singleton objects** (*Recommendation*): Adds indirection for no clear gain. In a game that already uses Jecs, singleton components are a normal way to hold global state.
- **Hallucinating Matter/Flecs APIs on Jecs:** Jecs uses `world:entity()`, `world:component()`, `world:set(e, id, val)`, `world:add(e, tag)`, `world:query(...)` — not `world:spawn(Component({ ... }))` from Matter.
- **Adding/removing ordinary components on every tick:** Each change moves the entity to another archetype and copies its component values. For flags that toggle often (status effects, one-frame markers), mark the id with `world:add(Stunned, jecs.DontFragment)` or use a boolean field inside a component. With `DontFragment`:
  - Add the trait before the id is first added to any entity.
  - Queries are slower to read it, because every row is checked. Term order matters: put the term that matches the fewest entities first.
  - A query made only of `DontFragment` terms cannot be `:cached()`.

## Audit Checklist

- [ ] ECS is justified by entity count or compositional complexity (not forced on trivial state).
- [ ] Components store plain data/tags only; systems execute in an explicit deterministic order.
- [ ] Queries use `:with()` / `:without()` and `jecs.pair()` for relationships.
- [ ] Query loops only delete the entity they are on; other structural changes go to a list applied after iteration.
- [ ] Stored entity ids are checked with `world:contains()` before use, including pair targets.
- [ ] Queries that run every frame are `:cached()` and created once.
- [ ] Frequently toggled ids use `jecs.DontFragment` (set before first use) or a boolean field.

## Sources

- [Ukendio/jecs](https://github.com/Ukendio/jecs): `how_to/` (entities, tags, singletons, queries, caching, wildcards, targets, cleanup, fragmentation, hooks, `044_dont_fragment`, `045_dont_fragment_queries`), `src/jecs.luau`, `CHANGELOG.md` (checked at `1.0.15`).
- [Wally link modules](https://github.com/UpliftGames/wally/blob/main/src/installation.rs) (no type re-exports).
- Pesde registry search for `jecs` (checked 2026-12-31).
- Roblox Creator Docs: `RunService` (`PreSimulation`, `PostSimulation`, `Heartbeat`).
