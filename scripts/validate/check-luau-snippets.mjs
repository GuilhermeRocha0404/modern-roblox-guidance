#!/usr/bin/env node
// Extracts all modern ```luau fenced code blocks from every guide and validates them with
// `luau-lsp analyze` (--!strict against official globalTypes.d.luau + ecosystem package stubs)
// and `selene` (std = "roblox").

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadAllGuides } from "../../skills/modern-roblox-guidance/scripts/cli.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const CACHE_ROBLOX = path.join(REPO_ROOT, ".cache", "roblox");
const CHECK_DIR = path.join(REPO_ROOT, ".cache", "luau-check");
const GLOBAL_TYPES = path.join(CACHE_ROBLOX, "globalTypes.d.luau");

const ECOSYSTEM_STUBS = {
  "stubs/jecs.luau": `--!strict
export type Entity = number
export type Id<T = any> = number

export type Query<T...> = {
	with: (self: Query<T...>, ...Id<any>) -> Query<T...>,
	without: (self: Query<T...>, ...Id<any>) -> Query<T...>,
	cached: (self: Query<T...>) -> Query<T...>,
	__iter: (self: Query<T...>) -> () -> (Entity, T...),
}

export type World = {
	entity: (self: World) -> Entity,
	component: <T>(self: World) -> Id<T>,
	set: <T>(self: World, entity: Entity, id: Id<T>, value: T) -> (),
	add: (self: World, entity: Entity, id: Id<any>) -> (),
	get: <T>(self: World, entity: Entity, id: Id<T>) -> T?,
	has: (self: World, entity: Entity, ...Id<any>) -> boolean,
	remove: (self: World, entity: Entity, id: Id<any>) -> (),
	delete: (self: World, entity: Entity) -> (),
	query: (self: World, ...Id<any>) -> any,
}

local jecs = {}
jecs.Wildcard = (0 :: any) :: Id<any>
jecs.ChildOf = (0 :: any) :: Id<nil>
function jecs.world(): World
	return (nil :: any) :: World
end
jecs.World = {
	new = function(): World
		return (nil :: any) :: World
	end,
}
function jecs.pair(first: Id<any>, second: Entity): Id<any>
	return (0 :: any) :: Id<any>
end
return jecs
`,
  "stubs/ByteNetMax.luau": `--!strict
local ByteNet = {}
ByteNet.uint8 = (nil :: any)
ByteNet.vec3 = (nil :: any)
ByteNet.string = (nil :: any)
function ByteNet.struct(fields: { [string]: any }): any
	return fields
end
function ByteNet.definePacket(config: { reliabilityType: string?, value: any }): any
	return config
end
function ByteNet.defineNamespace<T>(name: string, builder: () -> T): T
	return builder()
end
return ByteNet
`,
  "stubs/ProfileStore.luau": `--!strict
export type Signal = {
	Connect: (self: Signal, fn: () -> ()) -> { Disconnect: (self: any) -> () },
}

export type Profile<T> = {
	Data: T,
	LastSavedData: T,
	OnSessionEnd: Signal,
	OnAfterSave: Signal,
	AddUserId: (self: Profile<T>, userId: number) -> (),
	Reconcile: (self: Profile<T>) -> (),
	EndSession: (self: Profile<T>) -> (),
}

export type ProfileStoreInstance<T> = {
	StartSessionAsync: (
		self: ProfileStoreInstance<T>,
		key: string,
		options: { Cancel: (() -> boolean)?, Steal: boolean? }?
	) -> Profile<T>?,
}

local ProfileStore = {}
function ProfileStore.New<T>(storeName: string, template: T): ProfileStoreInstance<T>
	return (nil :: any) :: ProfileStoreInstance<T>
end
return ProfileStore
`
};

function extractLuauBlocks(markdown) {
  const blocks = [];
  const re = /```luau([^\r\n]*)\r?\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(markdown)) !== null) {
    const info = m[1].trim().toLowerCase();
    // Skip explicitly marked legacy/bad/skip blocks
    if (info.includes("legacy") || info.includes("bad") || info.includes("skip")) continue;
    blocks.push(m[2]);
  }
  return blocks;
}

function runTool(cmd, args, cwd) {
  return spawnSync(cmd, args, {
    cwd,
    encoding: "utf8"
  });
}

function main() {
  if (!fs.existsSync(GLOBAL_TYPES)) {
    console.error(`Missing ${GLOBAL_TYPES}. Run 'npm run fetch:roblox' first.`);
    process.exit(1);
  }

  fs.rmSync(CHECK_DIR, { recursive: true, force: true });
  const snippetsDir = path.join(CHECK_DIR, "snippets");
  const stubsDir = path.join(CHECK_DIR, "stubs");
  fs.mkdirSync(snippetsDir, { recursive: true });
  fs.mkdirSync(stubsDir, { recursive: true });

  for (const [rel, content] of Object.entries(ECOSYSTEM_STUBS)) {
    fs.writeFileSync(path.join(CHECK_DIR, rel), content, "utf8");
  }

  const guides = loadAllGuides();
  const extractedFiles = [];
  const snippetChildren = [];

  for (const guide of guides) {
    const blocks = extractLuauBlocks(guide.body);
    blocks.forEach((code, idx) => {
      const fileName = `${guide.category}__${guide.id}__${idx + 1}.luau`;
      const fullPath = path.join(snippetsDir, fileName);
      fs.writeFileSync(fullPath, code, "utf8");
      extractedFiles.push(fullPath);
      snippetChildren.push({
        name: fileName.replace(".luau", ""),
        className: "ModuleScript",
        filePaths: [path.relative(REPO_ROOT, fullPath).replace(/\\/g, "/")]
      });
    });
  }

  // Build Rojo-compatible sourcemap so luau-lsp resolves ReplicatedStorage.Packages & ServerScriptService.ServerPackages
  const sourcemap = {
    name: "ModernRobloxGuidanceCheck",
    className: "DataModel",
    children: [
      {
        name: "ReplicatedStorage",
        className: "ReplicatedStorage",
        children: [
          {
            name: "Packages",
            className: "Folder",
            children: [
              {
                name: "jecs",
                className: "ModuleScript",
                filePaths: [".cache/luau-check/stubs/jecs.luau"]
              },
              {
                name: "ByteNetMax",
                className: "ModuleScript",
                filePaths: [".cache/luau-check/stubs/ByteNetMax.luau"]
              }
            ]
          },
          {
            name: "GuideSnippets",
            className: "Folder",
            children: snippetChildren
          }
        ]
      },
      {
        name: "ServerScriptService",
        className: "ServerScriptService",
        children: [
          {
            name: "ServerPackages",
            className: "Folder",
            children: [
              {
                name: "ProfileStore",
                className: "ModuleScript",
                filePaths: [".cache/luau-check/stubs/ProfileStore.luau"]
              }
            ]
          }
        ]
      }
    ]
  };

  const sourcemapPath = path.join(CHECK_DIR, "sourcemap.json");
  fs.writeFileSync(sourcemapPath, JSON.stringify(sourcemap, null, 2), "utf8");

  console.log(`[info] Extracted ${extractedFiles.length} Luau code block(s) from ${guides.length} guides.`);

  // 1. Run luau-lsp analyze
  const lspRes = runTool(
    "luau-lsp",
    [
      "analyze",
      `--definitions=${path.relative(REPO_ROOT, GLOBAL_TYPES)}`,
      `--sourcemap=${path.relative(REPO_ROOT, sourcemapPath)}`,
      "--ignore=.cache/luau-check/stubs/**",
      path.relative(REPO_ROOT, snippetsDir)
    ],
    REPO_ROOT
  );

  if (lspRes.error) {
    console.error(`[fail] Could not execute luau-lsp: ${lspRes.error.message}`);
    process.exit(1);
  }
  if (lspRes.status !== 0) {
    console.error("[fail] luau-lsp analyze reported errors:\n" + (lspRes.stdout || "") + (lspRes.stderr || ""));
    process.exit(1);
  }
  console.log(`[ok] luau-lsp analyze passed with 0 errors across ${extractedFiles.length} strict Luau snippets.`);

  // 2. Run selene
  const seleneRes = runTool(
    "selene",
    [path.relative(REPO_ROOT, snippetsDir)],
    REPO_ROOT
  );

  if (seleneRes.error) {
    console.error(`[fail] Could not execute selene: ${seleneRes.error.message}`);
    process.exit(1);
  }
  if (seleneRes.status !== 0) {
    console.error("[fail] selene reported lint errors:\n" + (seleneRes.stdout || "") + (seleneRes.stderr || ""));
    process.exit(1);
  }
  console.log(`[ok] selene passed with 0 errors across ${extractedFiles.length} strict Luau snippets.`);
}

main();
