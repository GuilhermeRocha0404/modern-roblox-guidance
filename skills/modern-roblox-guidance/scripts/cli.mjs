#!/usr/bin/env node
// Modern Roblox Guidance CLI — zero external dependencies (Node >= 18 ESM).
// Subcommands: search, retrieve, list, legacy-scan

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { LEGACY_RULES, maskLuauNonCode } from "./legacy-rules.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SKILL_ROOT = path.resolve(__dirname, "..");
const GUIDES_DIR = path.join(SKILL_ROOT, "guides");

const MAX_INLINE_BYTES = 9500;
const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "Packages",
  "ServerPackages",
  "DevPackages",
  ".cache",
  "dist",
  "build"
]);

// Domain synonyms to translate user intent into Roblox engine mechanisms.
const SYNONYMS = {
  dupe: ["duping", "session", "locking", "profilestore", "persistence", "updateasync"],
  duping: ["session", "locking", "profilestore", "persistence", "updateasync"],
  save: ["datastore", "persistence", "profilestore", "updateasync"],
  saving: ["datastore", "persistence", "profilestore", "updateasync"],
  inventory: ["persistence", "profilestore", "datastore", "jecs"],
  robux: ["marketplace", "processreceipt", "monetization", "purchase", "product"],
  monetize: ["marketplace", "processreceipt", "purchase", "gamepass"],
  monetization: ["marketplace", "processreceipt", "purchase", "gamepass"],
  gamepass: ["marketplace", "purchase", "monetization"],
  gamepasses: ["marketplace", "purchase", "monetization"],
  purchase: ["marketplace", "processreceipt", "idempotent", "receipt"],
  receipt: ["marketplace", "processreceipt"],
  dash: ["constraint", "movers", "linearvelocity", "physics", "impulse"],
  knockback: ["constraint", "movers", "linearvelocity", "vectorforce", "impulse"],
  hover: ["constraint", "movers", "alignposition", "alignorientation"],
  fly: ["constraint", "movers", "linearvelocity", "alignorientation", "aircontroller"],
  bodyvelocity: ["constraint", "movers", "linearvelocity"],
  bodygyro: ["constraint", "movers", "alignorientation"],
  hitscan: ["raycast", "spatial", "queries", "shapecast"],
  bullet: ["raycast", "shapecast", "spatial", "queries"],
  hitbox: ["shapecast", "blockcast", "spherecast", "overlap", "spatial"],
  overlap: ["spatial", "queries", "overlapparams", "getpartboundsinbox"],
  npc: ["pathfinding", "navigation", "computeasync", "ai"],
  enemy: ["pathfinding", "navigation", "ai"],
  bot: ["pathfinding", "navigation"],
  navmesh: ["pathfinding", "navigation", "pathfindinglink", "pathfindingmodifier"],
  parkour: ["controllermanager", "groundcontroller", "aircontroller", "character"],
  climb: ["controllermanager", "climbcontroller", "character"],
  swim: ["controllermanager", "swimcontroller", "character"],
  multithread: ["parallel", "actor", "desynchronize", "sharedtable"],
  multithreading: ["parallel", "actor", "desynchronize", "sharedtable"],
  threads: ["parallel", "actor", "desynchronize", "sharedtable"],
  cores: ["parallel", "actor", "desynchronize"],
  exploit: ["security", "networking", "server", "authoritative", "validation"],
  exploiter: ["security", "networking", "server", "authoritative", "validation"],
  anticheat: ["security", "networking", "server", "authority", "validation"],
  cheat: ["security", "networking", "server", "authority"],
  packet: ["blink", "bytenet", "buffer", "networking"],
  bandwidth: ["blink", "bytenet", "buffer", "networking", "unreliableremoteevent"],
  serialize: ["buffer", "blink", "bytenet", "binary"],
  binary: ["buffer", "native", "blink", "bytenet"],
  ecs: ["jecs", "entity", "component", "archetype", "world"],
  entities: ["jecs", "ecs", "component"],
  keybind: ["input", "inputaction", "inputbinding", "inputcontext"],
  keybinds: ["input", "inputaction", "inputbinding", "inputcontext"],
  controls: ["input", "inputaction", "inputbinding", "gamepad", "touch"],
  gamepad: ["input", "inputaction", "inputbinding", "ui"],
  sprint: ["input", "inputaction", "inputcontext"],
  css: ["stylesheet", "stylerule", "stylelink", "ui", "styling"],
  theme: ["stylesheet", "stylerule", "stylederive", "ui"],
  slider: ["uidragdetector", "ui"],
  drag: ["uidragdetector", "ui"],
  chat: ["textchatservice", "ui"],
  sound: ["audio", "audioplayer", "audioemitter", "wire"],
  music: ["audio", "audioplayer", "audiofader", "wire"],
  reverb: ["audio", "spatial", "audioreverb", "wire"],
  blender: ["assets-3d", "glb", "gltf", "fbx", "pbr", "surfaceappearance", "modular"],
  glb: ["assets-3d", "blender", "gltf", "mesh"],
  gltf: ["assets-3d", "blender", "glb", "mesh"],
  fbx: ["assets-3d", "blender", "mesh", "scale"],
  pbr: ["surfaceappearance", "assets-3d", "normalmap", "roughness", "metalness"],
  texture: ["surfaceappearance", "pbr", "assets-3d"],
  textures: ["surfaceappearance", "pbr", "assets-3d"],
  modular: ["modular-kits-and-attachments", "attachments", "assets-3d", "collisionfidelity"],
  kit: ["modular-kits-and-attachments", "assets-3d"],
  collision: ["collisionfidelity", "physics", "assets-3d", "collisiongroup"],
  rojo: ["workflow", "rojo-studio-mcp", "project", "sync"],
  mcp: ["rojo-studio-mcp", "workflow", "studio"],
  wally: ["workflow", "rokit", "pesde"],
  pesde: ["workflow", "rokit", "wally"],
  rokit: ["workflow", "rojo", "selene", "luau-lsp"],
  leak: ["memory", "cleanup", "connection", "destroying", "trove"],
  leaks: ["memory", "cleanup", "connection", "destroying", "trove"],
  maid: ["memory", "cleanup", "trove", "connection"],
  trove: ["memory", "cleanup", "connection", "destroying"],
  streaming: ["streaming-enabled-models", "modelstreamingmode", "atomic", "persistent"],
  waitforchild: ["streaming-enabled-models", "atomic", "engine-core"],
  heartbeat: ["engine-core", "runservice", "postsimulation", "presimulation"],
  renderstepped: ["engine-core", "runservice", "prerender"]
};

// Words found in almost any Roblox query. Alone they say nothing about which guide fits.
const GENERIC_TOKENS = new Set([
  "roblox", "game", "games", "player", "players", "place", "places", "between",
  "the", "and", "for", "with", "from", "how", "to", "in", "on", "of", "my"
]);

export function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: content };
  const rawYaml = match[1];
  const body = match[2];
  const meta = {};
  let currentListKey = null;

  for (const rawLine of rawYaml.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim() || line.trim().startsWith("#")) continue;

    const listMatch = line.match(/^\s*-\s+(.*)$/);
    if (listMatch && currentListKey) {
      meta[currentListKey].push(stripQuotes(listMatch[1].trim()));
      continue;
    }

    const kvMatch = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1];
      const val = kvMatch[2].trim();
      if (val === "") {
        meta[key] = [];
        currentListKey = key;
      } else if (val.startsWith("[") && val.endsWith("]")) {
        const inner = val.slice(1, -1).trim();
        meta[key] = inner
          ? inner
              .split(",")
              .map((item) => stripQuotes(item.trim()))
              .filter(Boolean)
          : [];
        currentListKey = null;
      } else {
        meta[key] = stripQuotes(val);
        currentListKey = null;
      }
    }
  }

  return { meta, body };
}

function stripQuotes(s) {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

export function loadAllGuides(guidesDir = GUIDES_DIR) {
  const guides = [];
  if (!fs.existsSync(guidesDir)) return guides;

  const categories = fs.readdirSync(guidesDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  for (const catDir of categories) {
    const catPath = path.join(guidesDir, catDir.name);
    const files = fs.readdirSync(catPath, { withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith(".md"));
    for (const file of files) {
      const fullPath = path.join(catPath, file.name);
      const raw = fs.readFileSync(fullPath, "utf8");
      const { meta, body } = parseFrontmatter(raw);
      const id = meta.name || path.basename(file.name, ".md");
      guides.push({
        id,
        aliases: Array.isArray(meta.aliases) ? meta.aliases : [],
        category: meta.category || catDir.name,
        kind: meta.kind || "use-case",
        maturity: meta.maturity || "live",
        lastVerified: typeof meta["last-verified"] === "string" ? meta["last-verified"] : null,
        description: meta.description || "",
        robloxApis: Array.isArray(meta["roblox-apis"]) ? meta["roblox-apis"] : [],
        tags: Array.isArray(meta.tags) ? meta.tags : [],
        filePath: fullPath,
        raw,
        body
      });
    }
  }

  guides.sort((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
  return guides;
}

function tokenize(text) {
  const expanded = text.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  const rawTokens = expanded.split(/[^a-z0-9_+-]+/).filter((t) => t.length >= 2);
  const fullCompact = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter((t) => t.length >= 2);
  return Array.from(new Set([...rawTokens, ...fullCompact]));
}

export function searchGuides(query, options = {}) {
  const { limit = 8, category = null, guides = loadAllGuides() } = options;
  const queryLower = query.trim().toLowerCase();
  if (!queryLower) return [];

  const allTokens = tokenize(query);
  if (allTokens.length === 0) return [];
  const specificTokens = allTokens.filter((t) => !GENERIC_TOKENS.has(t));
  const baseTokens = specificTokens.length > 0 ? specificTokens : allTokens;

  const expandedTokens = new Set(baseTokens);
  for (const tok of baseTokens) {
    const syns = SYNONYMS[tok];
    if (syns) {
      for (const s of syns) expandedTokens.add(s);
    }
  }

  const scored = [];
  for (const guide of guides) {
    if (category && guide.category !== category) continue;

    const idLower = guide.id.toLowerCase();
    const aliasLowerList = (guide.aliases || []).map((a) => a.toLowerCase());
    const ALIAS_STOP_TOKENS = new Set(["beta", "preview", "experimental"]);
    const idAndAliasTokens = new Set([
      ...tokenize(guide.id),
      ...(guide.aliases || []).flatMap((a) => tokenize(a)).filter((t) => !ALIAS_STOP_TOKENS.has(t))
    ]);
    const catLower = guide.category.toLowerCase();
    const descLower = guide.description.toLowerCase();
    const descTokens = new Set(tokenize(guide.description));
    const tagSet = new Set(guide.tags.flatMap((t) => tokenize(t)));
    const apiLowerList = guide.robloxApis.map((a) => a.toLowerCase());
    const apiTokens = new Set(guide.robloxApis.flatMap((a) => tokenize(a)));
    const bodyTokens = new Set(tokenize(guide.body));

    let score = 0;
    let directHits = 0;

    // Exact ID, alias, or exact API match
    if (idLower === queryLower || aliasLowerList.includes(queryLower)) {
      score += 40;
      directHits += 3;
    }
    for (const api of apiLowerList) {
      if (queryLower.includes(api) && api.length >= 4 && !(GENERIC_TOKENS.has(api) && specificTokens.length > 0)) {
        score += 18;
        directHits += 2;
      }
    }

    // Score base user tokens (higher weight — whole-token matching avoids substring noise like 'item' -> 'UIFlexItem')
    for (const tok of baseTokens) {
      let matched = false;
      if (idAndAliasTokens.has(tok)) {
        score += 12;
        matched = true;
      }
      if (apiTokens.has(tok)) {
        score += 11;
        matched = true;
      }
      if (tagSet.has(tok)) {
        score += 9;
        matched = true;
      }
      if (catLower === tok) {
        score += 7;
        matched = true;
      }
      if (descTokens.has(tok)) {
        score += 6;
        matched = true;
      }
      if (bodyTokens.has(tok)) {
        score += 2;
        matched = true;
      }
      if (matched) directHits++;
    }

    // Score synonym tokens (lower weight, helps intent mapping)
    for (const tok of expandedTokens) {
      if (baseTokens.includes(tok)) continue;
      if (idAndAliasTokens.has(tok)) score += 6;
      if (apiTokens.has(tok)) score += 5;
      if (tagSet.has(tok)) score += 4;
      if (descTokens.has(tok)) score += 3;
      if (catLower === tok) score += 3;
    }

    // Slight boost for use-case/ecosystem guides on specific multi-word queries
    if (baseTokens.length >= 2 && guide.kind !== "discipline" && score > 0) {
      score += 1.5;
    }

    // Require meaningful signal so unrelated guides/queries are excluded
    if (score >= 10 && (directHits >= 1 || score >= 14)) {
      scored.push({ guide, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.guide.id.localeCompare(b.guide.id));
  if (scored.length === 0) return [];

  // Relative relevance cutoff: drop weak tail results (< 35% of top score) to avoid polluting agent context
  const topScore = scored[0].score;
  const minScore = Math.max(10, topScore * 0.35);
  return scored
    .filter((entry) => entry.score >= minScore)
    .slice(0, limit)
    .map(({ guide }) => ({
      id: guide.id,
      category: guide.category,
      kind: guide.kind,
      maturity: guide.maturity,
      description: guide.description
    }));
}

export function retrieveGuides(idsInput, guides = loadAllGuides()) {
  const requested = idsInput
    .flatMap((part) => part.split(","))
    .map((s) => s.trim())
    .filter(Boolean);

  const byId = new Map();
  for (const g of guides) {
    byId.set(g.id, { guide: g, usedAlias: null });
    byId.set(`${g.category}/${g.id}`, { guide: g, usedAlias: null });
  }
  for (const g of guides) {
    for (const alias of g.aliases || []) {
      if (!byId.has(alias)) {
        byId.set(alias, { guide: g, usedAlias: alias });
      }
      const catAlias = `${g.category}/${alias}`;
      if (!byId.has(catAlias)) {
        byId.set(catAlias, { guide: g, usedAlias: alias });
      }
    }
  }

  const found = [];
  const missing = [];
  const deprecatedAliases = [];
  const seen = new Set();
  const seenAliases = new Set();

  for (const req of requested) {
    const entry = byId.get(req);
    if (!entry) {
      missing.push(req);
      continue;
    }
    const { guide: g, usedAlias } = entry;
    if (usedAlias && !seenAliases.has(usedAlias)) {
      seenAliases.add(usedAlias);
      deprecatedAliases.push({ alias: usedAlias, canonicalId: g.id });
    }
    if (!seen.has(g.id)) {
      seen.add(g.id);
      found.push(g);
    }
  }

  return { found, missing, deprecatedAliases };
}

function walkFiles(targetPath) {
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return [targetPath];

  const files = [];
  const stack = [targetPath];
  while (stack.length > 0) {
    const dir = stack.pop();
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      // Claude Code keeps full copies of the project here, which would repeat every finding.
      if (entry.name === "worktrees" && path.basename(dir) === ".claude") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        files.push(full);
      }
    }
  }
  files.sort();
  return files;
}

function getLineCol(source, index) {
  const before = source.slice(0, index);
  const lines = before.split(/\r?\n/);
  const line = lines.length;
  const column = lines[lines.length - 1].length + 1;
  return { line, column };
}

export function runLegacyScan(targetPath) {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Path not found: ${targetPath}`);
  }

  const allFiles = walkFiles(resolved);
  const findings = [];
  let scannedFiles = 0;

  for (const filePath of allFiles) {
    const ext = path.extname(filePath).toLowerCase();
    const isLuau = ext === ".luau" || ext === ".lua";
    const isConfigOrDoc = ext === ".json" || ext === ".toml" || ext === ".md";
    if (!isLuau && !isConfigOrDoc) continue;

    scannedFiles++;
    const raw = fs.readFileSync(filePath, "utf8");
    const rawLines = raw.split(/\r?\n/);
    const masked = isLuau ? maskLuauNonCode(raw) : raw;
    const withStrings = isLuau ? maskLuauNonCode(raw, { keepStrings: true }) : raw;
    const relFile = path.relative(process.cwd(), filePath).replace(/\\/g, "/");

    for (const rule of LEGACY_RULES) {
      if (rule.fileScope === "config-or-doc" && !isConfigOrDoc) continue;
      if (rule.fileScope !== "config-or-doc" && !isLuau) continue;

      if (typeof rule.checkFile === "function") {
        const hits = rule.checkFile(raw, filePath, masked);
        for (const hit of hits) {
          findings.push({
            ruleId: rule.ruleId,
            guideId: rule.guideId,
            severity: rule.severity,
            file: relFile,
            line: hit.line,
            column: hit.column,
            snippet: hit.snippet,
            message: hit.message,
            keepWhen: rule.keepWhen,
            dropWhen: rule.dropWhen
          });
        }
        continue;
      }

      const scanText = rule.fileScope === "luau-with-strings" ? withStrings : masked;
      const re = new RegExp(rule.pattern.source, rule.pattern.flags);
      const seenRuleLines = new Set();
      let m;
      while ((m = re.exec(scanText)) !== null) {
        // Rules that can see strings must still start in code, not inside a string
        if (masked[m.index] !== raw[m.index]) continue;
        const { line, column } = getLineCol(raw, m.index);
        // Deduplicate multiple hits of the same rule on the same line (e.g. ProfileService:LoadProfileAsync)
        if (seenRuleLines.has(line)) continue;
        seenRuleLines.add(line);
        const snippet = (rawLines[line - 1] || "").trim().slice(0, 120);
        const message = rule.message.replace("$1", m[1] || m[0]);
        findings.push({
          ruleId: rule.ruleId,
          guideId: rule.guideId,
          severity: rule.severity,
          file: relFile,
          line,
          column,
          snippet,
          message,
          keepWhen: rule.keepWhen,
          dropWhen: rule.dropWhen
        });
      }
    }
  }

  return {
    version: "1.0.0",
    scannedFiles,
    findingCount: findings.length,
    findings
  };
}

const FALLBACK_VERSION = "1.1.4";

function getCliVersion() {
  try {
    const pkgPath = path.resolve(SKILL_ROOT, "..", "..", "package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (typeof pkg.version === "string" && pkg.version.trim()) {
        return pkg.version.trim();
      }
    }
  } catch {
    // Self-contained skill installs (e.g. npx skills add) do not copy root package.json.
  }
  return FALLBACK_VERSION;
}

function printHelp() {
  console.log(`modern-roblox-guidance CLI v${getCliVersion()}

Usage:
  modern-roblox-guidance search "<query>" [--limit N] [--category <cat>]
  modern-roblox-guidance retrieve "<id1>,<id2>" [--inline]
  modern-roblox-guidance list [--categories] [-c <category>]
  modern-roblox-guidance legacy-scan <path> [--json] [--inline] [--fail-on-findings]
  modern-roblox-guidance --version
`);
}

function failUsage(message) {
  console.error(message);
  process.exit(1);
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "--help" || cmd === "-h") {
    printHelp();
    process.exit(0);
  }

  if (cmd === "--version" || cmd === "-v") {
    console.log(getCliVersion());
    process.exit(0);
  }

  if (cmd === "search") {
    let limit = 8;
    let category = null;
    const queryParts = [];
    for (let i = 1; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--limit") {
        const rawLimit = args[++i];
        const parsedLimit = rawLimit !== undefined && /^\d+$/.test(rawLimit) ? Number(rawLimit) : NaN;
        if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
          failUsage(`Invalid --limit value '${rawLimit ?? ""}' (expected positive integer).`);
        }
        limit = parsedLimit;
      } else if (arg === "--category" || arg === "-c") {
        const rawCat = args[++i];
        if (!rawCat || rawCat.startsWith("-")) {
          failUsage(`Missing value for ${arg}.`);
        }
        category = rawCat;
      } else if (arg.startsWith("-")) {
        failUsage(`Unknown flag for search: ${arg}`);
      } else {
        queryParts.push(arg);
      }
    }
    if (queryParts.length === 0) {
      failUsage("Usage: modern-roblox-guidance search <query> [--limit N] [--category <cat>]");
    }
    const results = searchGuides(queryParts.join(" "), { limit, category });
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  if (cmd === "retrieve") {
    let inline = false;
    const ids = [];
    for (let i = 1; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--inline") {
        inline = true;
      } else if (arg.startsWith("-")) {
        failUsage(`Unknown flag for retrieve: ${arg}`);
      } else {
        ids.push(arg);
      }
    }
    if (ids.length === 0) {
      failUsage("Usage: modern-roblox-guidance retrieve <id1>,<id2> [--inline]");
    }
    const { found, missing, deprecatedAliases } = retrieveGuides(ids);
    for (const { alias, canonicalId } of deprecatedAliases) {
      console.error(
        `[deprecated] Guide ID '${alias}' is an alias for '${canonicalId}' and will be removed in v1.3.0.`
      );
    }
    if (missing.length > 0) {
      failUsage(`Unknown guide id(s): ${missing.join(", ")}`);
    }
    if (found.length === 0) {
      process.exit(1);
    }

    const combined = found
      .map((g) => `<!-- guide: ${g.category}/${g.id} | maturity: ${g.maturity} -->\n${g.raw.trim()}`)
      .join("\n\n---\n\n");

    const byteLen = Buffer.byteLength(combined, "utf8");
    if (!inline && byteLen > MAX_INLINE_BYTES) {
      const hash = crypto.createHash("sha1").update(found.map((g) => g.id).join(",")).digest("hex").slice(0, 10);
      const outPath = path.join(os.tmpdir(), `modern-roblox-guidance-${hash}.md`);
      fs.writeFileSync(outPath, combined + "\n", "utf8");
      console.log(
        JSON.stringify(
          {
            spilledToFile: outPath,
            bytes: byteLen,
            guides: found.map((g) => g.id),
            note: "Output exceeded 9.5 KB. Read the full file path with your file-reading tool."
          },
          null,
          2
        )
      );
      return;
    }

    console.log(combined);
    return;
  }

  if (cmd === "list") {
    const guides = loadAllGuides();
    let categoriesOnly = false;
    let category = null;
    for (let i = 1; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--categories") {
        categoriesOnly = true;
      } else if (arg === "-c" || arg === "--category") {
        const rawCat = args[++i];
        if (!rawCat || rawCat.startsWith("-")) {
          failUsage(`Missing value for ${arg}.`);
        }
        category = rawCat;
      } else {
        failUsage(`Unknown argument for list: ${arg}`);
      }
    }
    if (categoriesOnly) {
      const counts = {};
      for (const g of guides) counts[g.category] = (counts[g.category] || 0) + 1;
      console.log(JSON.stringify(counts, null, 2));
      return;
    }
    const filtered = category ? guides.filter((g) => g.category === category) : guides;
    console.log(
      JSON.stringify(
        filtered.map((g) => ({
          id: g.id,
          category: g.category,
          kind: g.kind,
          maturity: g.maturity,
          description: g.description
        })),
        null,
        2
      )
    );
    return;
  }

  if (cmd === "legacy-scan") {
    let asJson = false;
    let inline = false;
    let failOnFindings = false;
    const targets = [];
    for (let i = 1; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--json") {
        asJson = true;
      } else if (arg === "--inline") {
        inline = true;
      } else if (arg === "--fail-on-findings") {
        failOnFindings = true;
      } else if (arg.startsWith("-")) {
        failUsage(`Unknown flag for legacy-scan: ${arg}`);
      } else {
        targets.push(arg);
      }
    }
    if (targets.length > 1) {
      failUsage("Usage: modern-roblox-guidance legacy-scan [path] [--json] [--inline] [--fail-on-findings]");
    }
    const target = targets[0] || ".";
    const report = runLegacyScan(target);
    if (asJson) {
      const jsonText = JSON.stringify(report, null, 2);
      const byteLen = Buffer.byteLength(jsonText, "utf8");
      if (!inline && byteLen > MAX_INLINE_BYTES) {
        const hash = crypto.createHash("sha1").update(jsonText).digest("hex").slice(0, 10);
        const outPath = path.join(os.tmpdir(), `modern-roblox-legacy-scan-${hash}.json`);
        fs.writeFileSync(outPath, jsonText + "\n", "utf8");
        console.log(
          JSON.stringify(
            {
              spilledToFile: outPath,
              bytes: byteLen,
              scannedFiles: report.scannedFiles,
              findingCount: report.findingCount,
              note: "legacy-scan output exceeded 9.5 KB. Read the full JSON file path with your file-reading tool."
            },
            null,
            2
          )
        );
        if (failOnFindings && report.findingCount > 0) {
          process.exit(1);
        }
        return;
      }
      console.log(jsonText);
    } else {
      console.log(`Scanned ${report.scannedFiles} file(s), found ${report.findingCount} potential legacy pattern(s).`);
      for (const f of report.findings) {
        console.log(`[${f.severity.toUpperCase()}] ${f.file}:${f.line}:${f.column} (${f.ruleId} -> ${f.guideId}) ${f.message}`);
      }
    }
    if (failOnFindings && report.findingCount > 0) {
      process.exit(1);
    }
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  main();
}
