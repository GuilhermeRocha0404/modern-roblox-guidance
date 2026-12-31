#!/usr/bin/env node
// Extracts all modern ```luau fenced code blocks from every guide and validates them with
// `luau-lsp analyze` (--!strict against official globalTypes.d.luau + ecosystem package stubs)
// and `selene` (std = "roblox-math": the Roblox standard library plus `math.isfinite`).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadAllGuides } from "../../skills/modern-roblox-guidance/scripts/cli.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const CACHE_ROBLOX = path.join(REPO_ROOT, ".cache", "roblox");
const CACHE_UPSTREAM = path.join(REPO_ROOT, ".cache", "upstream-libs");
const CHECK_DIR = path.join(REPO_ROOT, ".cache", "luau-check");
const GLOBAL_TYPES = path.join(CACHE_ROBLOX, "globalTypes.d.luau");
const USE_UPSTREAM = process.argv.includes("--upstream");

const UPSTREAM_LIBS = [
  {
    name: "jecs.luau",
    url: "https://raw.githubusercontent.com/Ukendio/jecs/main/src/jecs.luau",
    minBytes: 10000
  },
  {
    name: "ProfileStore.luau",
    url: "https://raw.githubusercontent.com/MadStudioRoblox/ProfileStore/main/ProfileStore.luau",
    minBytes: 10000
  },
  {
    name: "ByteNetMax.types.luau",
    url: "https://raw.githubusercontent.com/Elitriare/ByteNet-Max/main/src/types.luau",
    minBytes: 2000
  }
];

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
	contains: (self: World, entity: Entity) -> boolean,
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
	IsActive: (self: Profile<T>) -> boolean,
	Save: (self: Profile<T>) -> (),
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
`,
  // Project modules that usage examples require. Signatures mirror the libraries' own types.
  "stubs/CombatNet.luau": `--!strict
export type Packet<T> = {
	send: (data: T) -> (),
	sendTo: (data: T, player: Player) -> (),
	sendToAll: (data: T) -> (),
	listen: (callback: (data: T, player: Player?) -> ()) -> () -> (),
}

return (nil :: any) :: {
	packets: {
		useAbility: Packet<{ abilityId: number, aimDirection: Vector3 }>,
		aimPreview: Packet<{ direction: Vector3 }>,
	},
}
`,
  "stubs/BlinkServer.luau": `--!strict
return (nil :: any) :: {
	UseAbility: {
		On: (listener: (player: Player, value: { AbilityId: number, AimDirection: Vector3 }) -> ()) -> () -> (),
	},
}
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

async function fetchUpstreamLibs() {
  fs.mkdirSync(CACHE_UPSTREAM, { recursive: true });
  for (const lib of UPSTREAM_LIBS) {
    const res = await fetch(lib.url, {
      headers: { "User-Agent": "modern-roblox-guidance-validator/1.0" }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${lib.url}`);
    const text = await res.text();
    if (text.length < lib.minBytes) {
      throw new Error(`Unexpectedly small payload (${text.length} bytes) for ${lib.name}`);
    }
    fs.writeFileSync(path.join(CACHE_UPSTREAM, lib.name), text, "utf8");
    console.log(`[ok] Fetched upstream ${lib.name} (${Buffer.byteLength(text, "utf8")} bytes)`);
  }
  fs.writeFileSync(
    path.join(CACHE_UPSTREAM, "ByteNetMax.luau"),
    "--!strict\nlocal types = require(script.types)\nreturn (nil :: any) :: types.ByteNet\n",
    "utf8"
  );
}

function getSnippetDiagnostics(outputText) {
  return outputText
    .split(/\r?\n/)
    .filter(
      (line) =>
        (line.includes("GuideSnippets") || line.includes(".cache/luau-check/snippets") || line.includes(".cache\\luau-check\\snippets")) &&
        /(TypeError|SyntaxError|DeprecatedApi|UnknownGlobal|ParseError):/.test(line)
    );
}

async function main() {
  if (!fs.existsSync(GLOBAL_TYPES)) {
    console.error(`Missing ${GLOBAL_TYPES}. Run 'npm run fetch:roblox' first.`);
    process.exit(1);
  }

  if (USE_UPSTREAM) {
    await fetchUpstreamLibs();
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
                filePaths: [
                  USE_UPSTREAM
                    ? ".cache/upstream-libs/jecs.luau"
                    : ".cache/luau-check/stubs/jecs.luau"
                ]
              },
              {
                name: "ByteNetMax",
                className: "ModuleScript",
                filePaths: [
                  USE_UPSTREAM
                    ? ".cache/upstream-libs/ByteNetMax.luau"
                    : ".cache/luau-check/stubs/ByteNetMax.luau"
                ],
                children: USE_UPSTREAM
                  ? [
                      {
                        name: "types",
                        className: "ModuleScript",
                        filePaths: [".cache/upstream-libs/ByteNetMax.types.luau"]
                      }
                    ]
                  : []
              }
            ]
          },
          {
            name: "Shared",
            className: "Folder",
            children: [
              { name: "CombatNet", className: "ModuleScript", filePaths: [".cache/luau-check/stubs/CombatNet.luau"] },
              {
                name: "net",
                className: "Folder",
                children: [{ name: "Server", className: "ModuleScript", filePaths: [".cache/luau-check/stubs/BlinkServer.luau"] }]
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
                filePaths: [
                  USE_UPSTREAM
                    ? ".cache/upstream-libs/ProfileStore.luau"
                    : ".cache/luau-check/stubs/ProfileStore.luau"
                ]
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
  const combinedLsp = (lspRes.stdout || "") + "\n" + (lspRes.stderr || "");
  const snippetDiagnostics = getSnippetDiagnostics(combinedLsp);
  if (USE_UPSTREAM) {
    // Third-party upstream files (e.g., jecs.luau, ProfileStore.luau) may contain internal solver errors;
    // only fail when diagnostics originate in our own GuideSnippets.
    if (snippetDiagnostics.length > 0) {
      console.error("[fail] luau-lsp analyze reported snippet errors against upstream libs:\n" + snippetDiagnostics.join("\n"));
      process.exit(1);
    }
    console.log(`[ok] luau-lsp analyze (upstream mode) passed with 0 snippet errors across ${extractedFiles.length} strict Luau snippets.`);
    return;
  }
  if (lspRes.status !== 0 || snippetDiagnostics.length > 0) {
    console.error("[fail] luau-lsp analyze reported errors/warnings:\n" + combinedLsp);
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

main().catch((err) => {
  console.error(`[fail] check-luau-snippets: ${err.message}`);
  process.exit(1);
});
